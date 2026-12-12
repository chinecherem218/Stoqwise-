import React, { useState } from 'react';
import { Check, Copy, KeyRound, Send, Webhook, Smartphone } from 'lucide-react';

type CodeLang = 'curl' | 'node' | 'python' | 'php';

export const GatewayDocsView: React.FC = () => {
  const [lang, setLang] = useState<CodeLang>('curl');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-gateway-host';

  const copySnippet = (id: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    });
  };

  const snippets: Record<CodeLang, string> = {
    curl: `curl -X POST "${origin}/api/v1/messages" \\
  -H "Authorization: Bearer stq_live_YOUR_API_KEY" \\
  -H "Idempotency-Key: parcel-88291-arrival" \\
  -H "Content-Type: application/json" \\
  -d '{
    "recipient": "+2348012345678",
    "message": "Hello Ada, your parcel 58321 has arrived at our Abuja depot.",
    "externalReference": "WAYBILL-58321"
  }'`,
    node: `const response = await fetch("${origin}/api/v1/messages", {
  method: "POST",
  headers: {
    "Authorization": "Bearer stq_live_YOUR_API_KEY",
    "Idempotency-Key": "parcel-88291-arrival",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    recipient: "+2348012345678",
    message: "Hello Ada, your parcel 58321 has arrived at our Abuja depot.",
    externalReference: "WAYBILL-58321"
  })
});
const result = await response.json();`,
    python: `import requests

res = requests.post(
    "${origin}/api/v1/messages",
    headers={
        "Authorization": "Bearer stq_live_YOUR_API_KEY",
        "Idempotency-Key": "parcel-88291-arrival",
    },
    json={
        "recipient": "+2348012345678",
        "message": "Hello Ada, your parcel 58321 has arrived at our Abuja depot.",
        "externalReference": "WAYBILL-58321",
    },
)
print(res.json())`,
    php: `<?php
$ch = curl_init("${origin}/api/v1/messages");
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, [
  "Authorization: Bearer stq_live_YOUR_API_KEY",
  "Idempotency-Key: parcel-88291-arrival",
  "Content-Type: application/json"
]);
curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
  "recipient" => "+2348012345678",
  "message" => "Hello Ada, your parcel 58321 has arrived at our Abuja depot.",
  "externalReference" => "WAYBILL-58321"
]));
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
echo curl_exec($ch);`,
  };

  const webhookVerifySnippet = `import crypto from "crypto";

function verifyStoqwiseWebhook(rawBody, signatureHeader, signingSecret) {
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((p) => p.split("=").map((s) => s.trim()))
  );
  const ts = Number(parts.t);
  if (!ts || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    throw new Error("Webhook timestamp outside 300s replay window");
  }
  const expected = crypto
    .createHmac("sha256", signingSecret)
    .update(\`\${ts}.\${rawBody}\`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
}`;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-10">
      <div className="space-y-3 border-b border-slate-200 pb-8">
        <p className="text-xs font-semibold text-[#0D9488]">REST API Reference · Version 1</p>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
          STOQWISE SMS Gateway API Documentation
        </h1>
        <p className="text-base text-slate-600 max-w-2xl leading-relaxed">
          Send SMS through your paired Android devices from any backend service, enforce idempotency against duplicate retries, inspect per-attempt telemetry, and verify HMAC-signed status callbacks.
        </p>
      </div>

      {/* Authentication & Base URL */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
            <KeyRound className="w-4 h-4 text-[#0D9488]" />
            <h2>Bearer Authentication</h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Create an API key from your Gateway Dashboard after verifying your email. Keys are hashed with SHA-256 on the server and shown once at creation.
          </p>
          <pre className="bg-[#0B1220] text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto">
            Authorization: Bearer stq_live_your_secret_key
          </pre>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
            <Smartphone className="w-4 h-4 text-[#2563EB]" />
            <h2>Honest Delivery States</h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Android carrier handoff (<code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">RESULT_OK</code>) sets{' '}
            <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">status = "sent"</code> with{' '}
            <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">deliveryConfirmed = false</code>. Only an explicit{' '}
            <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">SMS_DELIVERED</code> carrier report promotes status to{' '}
            <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">delivered</code>.
          </p>
        </div>
      </section>

      {/* Send SMS Quickstart */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Send className="w-4 h-4 text-[#0D9488]" />
              <h2>Queue an SMS Message</h2>
            </div>
            <p className="text-xs font-mono text-slate-500">POST /api/v1/messages</p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            {(['curl', 'node', 'python', 'php'] as CodeLang[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setLang(item)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  lang === item ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item === 'curl' ? 'cURL' : item === 'node' ? 'Node.js' : item === 'python' ? 'Python' : 'PHP'}
              </button>
            ))}
          </div>
        </div>
        <div className="relative bg-[#0B1220] p-5">
          <button
            type="button"
            onClick={() => copySnippet('send', snippets[lang])}
            className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
          >
            {copiedId === 'send' ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === 'send' ? 'Copied' : 'Copy'}</span>
          </button>
          <pre className="text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed pr-20">{snippets[lang]}</pre>
        </div>
      </section>

      {/* Endpoints Reference Table */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">API Endpoints Summary</h2>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <th className="py-3 px-6">Method</th>
              <th className="py-3 px-4">Endpoint</th>
              <th className="py-3 px-4">Scope</th>
              <th className="py-3 px-6">Purpose</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            <tr>
              <td className="py-3.5 px-6 font-mono font-semibold text-[#0D9488]">POST</td>
              <td className="py-3.5 px-4 font-mono text-slate-900">/api/v1/messages</td>
              <td className="py-3.5 px-4 font-mono text-slate-500">sms:send</td>
              <td className="py-3.5 px-6 text-slate-600">Queue SMS with optional deviceId and Idempotency-Key header.</td>
            </tr>
            <tr>
              <td className="py-3.5 px-6 font-mono font-semibold text-[#2563EB]">GET</td>
              <td className="py-3.5 px-4 font-mono text-slate-900">/api/v1/messages</td>
              <td className="py-3.5 px-4 font-mono text-slate-500">sms:read</td>
              <td className="py-3.5 px-6 text-slate-600">Paginated message log filtered by status or search query.</td>
            </tr>
            <tr>
              <td className="py-3.5 px-6 font-mono font-semibold text-[#2563EB]">GET</td>
              <td className="py-3.5 px-4 font-mono text-slate-900">/api/v1/messages/:id</td>
              <td className="py-3.5 px-4 font-mono text-slate-500">sms:read</td>
              <td className="py-3.5 px-6 text-slate-600">Single message state plus carrier attempt timeline.</td>
            </tr>
            <tr>
              <td className="py-3.5 px-6 font-mono font-semibold text-[#2563EB]">GET</td>
              <td className="py-3.5 px-4 font-mono text-slate-900">/api/v1/devices</td>
              <td className="py-3.5 px-4 font-mono text-slate-500">devices:read</td>
              <td className="py-3.5 px-6 text-slate-600">List paired Android phones, heartbeat, SIM slots, and permissions.</td>
            </tr>
            <tr>
              <td className="py-3.5 px-6 font-mono font-semibold text-[#2563EB]">GET</td>
              <td className="py-3.5 px-4 font-mono text-slate-900">/api/v1/usage</td>
              <td className="py-3.5 px-4 font-mono text-slate-500">usage:read</td>
              <td className="py-3.5 px-6 text-slate-600">Daily message volume, segment totals, and failure counts.</td>
            </tr>
            <tr>
              <td className="py-3.5 px-6 font-mono font-semibold text-[#0D9488]">POST</td>
              <td className="py-3.5 px-4 font-mono text-slate-900">/api/v1/webhooks</td>
              <td className="py-3.5 px-4 font-mono text-slate-500">webhooks:manage</td>
              <td className="py-3.5 px-6 text-slate-600">Register an HTTPS callback endpoint and receive signing secret once.</td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* Signed Webhook Verification */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Webhook className="w-4 h-4 text-[#2563EB]" />
              <h2>Verifying Webhook Signatures</h2>
            </div>
            <p className="text-xs text-slate-600">
              Every delivery includes <code className="font-mono bg-slate-100 px-1 rounded">X-Stoqwise-Signature: t=&lt;unix&gt;,v1=&lt;hmac_sha256&gt;</code>. Reject requests older than 300 seconds.
            </p>
          </div>
          <button
            type="button"
            onClick={() => copySnippet('webhook', webhookVerifySnippet)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
          >
            {copiedId === 'webhook' ? <Check className="w-3.5 h-3.5 text-teal-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === 'webhook' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="bg-[#0B1220] text-slate-100 p-5 text-xs font-mono overflow-x-auto leading-relaxed">
          {webhookVerifySnippet}
        </pre>
      </section>
    </div>
  );
};
